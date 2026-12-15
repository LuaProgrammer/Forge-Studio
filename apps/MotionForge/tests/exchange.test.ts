import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createDocument, createNode, defaultStyle, solid } from '@forge/drawing/model/factory';
import type { VNode } from '@forge/drawing/model/types';
import { convertVforge, parseVforge } from '../src/io/vforge-convert';

/** A document with one rectangle that remembers the animated layer it was. */
function doc(change: (n: VNode & { type: 'rect' }) => void = () => {}) {
  const d = createDocument(), n = createNode({ type: 'rect', name: 'Box', w: 100, h: 60, style: defaultStyle({ fill: solid('#ff0000') }) });
  const plain = convertVforge({ ...createDocument(), nodes: { [n.id]: n }, root: [n.id] }, '').layers[0];
  const layer = structuredClone({ ...plain, id: 'old', blend: 'add', fx: { echo: true } });
  layer.props.position = { v: [50, 30], k: [{ id: 'a', t: 0, v: [50, 30] }, { id: 'b', t: 1, v: [150, 30] }] };
  layer.props.rotation = { v: 0, k: [{ id: 'c', t: 0, v: 0 }, { id: 'd', t: 1, v: 720 }] };
  n.data = { motionforge: { layer, node: structuredClone(n) } };
  n.parent = d.root[0];
  change(n);
  d.nodes[n.id] = n;
  (d.nodes[d.root[0]] as VNode & { type: 'layer' }).children.push(n.id);
  return convertVforge(d, '').layers.find((l) => l.name === 'Box');
}

describe('layers that come back from another app', () => {
  it('are exactly what they were when nothing changed', () => {
    const L = doc();
    expect([L.blend, L.fx.echo, L.props.rotation.k.length]).toEqual(['add', true, 2]);
    expect(L.props.position.k.map((k: any) => k.v)).toEqual([[50, 30], [150, 30]]);
    expect(L.id).not.toBe('old');
  });
  it('take what changed and keep their animation', () => {
    const L = doc((n) => { n.transform.x += 20; n.transform.rotation = 10; n.style.fill = solid('#0000ff'); n.w = 200; n.transform.x -= 0; });
    expect(L.props.rotation.k.map((k: any) => k.v)).toEqual([10, 730]);
    expect(L.props.fill.v.color).toEqual([0, 0, 255, 1]);
    expect(L.props.size.v).toEqual([200, 60]);
    expect(L.props.position.k[1].v[0] - L.props.position.k[0].v[0]).toBe(100);
    expect(L.blend).toBe('add');
  });
});

describe('objects MotionForge has no place for', () => {
  it('stay with their layer', () => {
    const v = convertVforge(parseVforge(readFileSync(new URL('./fixtures/sample.vforge', import.meta.url), 'utf8')), 'sample.vforge');
    const cut = v.layers.find((l) => l.name === 'Cut');
    expect(cut.vforge.node.type).toBe('boolean');
    expect(cut.vforge.nodes.length).toBe(3);
    expect(v.layers.find((l) => l.name === 'Chamfer rect').vforge).toBeUndefined();
  });
});
